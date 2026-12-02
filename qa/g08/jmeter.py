"""Planes y ejecución no gráfica de G08. Las solicitudes se limitan a localhost."""

from collections import Counter
import csv
import json
import math
import os
from pathlib import Path
import subprocess
import sys
from threading import Event, Thread
import time
import xml.etree.ElementTree as ET

import psutil


PROFILES = {
    'smoke': ([(2, 0, 0, 30)], [('completo', 0, 30)]),
    'JM-01': ([(10, 30, 0, 300)], [('completo', 0, 300)]),
    'JM-02': (
        [(10, 0, 0, 540), (15, 0, 180, 360), (25, 0, 360, 180)],
        [('10 usuarios', 0, 180), ('25 usuarios', 180, 360), ('50 usuarios', 360, 540)],
    ),
    'JM-03': (
        [(10, 0, 0, 320)] + [(4, 0, 120 + group, 70) for group in range(10)],
        [('10 usuarios iniciales', 0, 120), ('subida', 120, 130), ('50 usuarios', 130, 190),
         ('bajada', 190, 200), ('10 usuarios recuperados', 200, 320)],
    ),
    'JM-04': (
        [(10, 0, 0, 900)],
        [('minutos 1 a 5', 0, 300), ('minutos 6 a 10', 300, 600), ('minutos 11 a 15', 600, 900)],
    ),
}

TRANSACTIONS = {'marcacion': 201, 'reporte': 200}

PREPARE = """
import groovy.json.JsonOutput

def position = vars.get('secuencia')
def sequence = position == null ? (ctx.getThreadNum() * 7 + 7) % 10 : position.toInteger()
vars.put('secuencia', (sequence + 1).toString())
def mark = sequence % 10 < 7
vars.put('qa_operation', mark ? 'marcacion' : 'reporte')
vars.put('qa_method', mark ? 'POST' : 'GET')
vars.put('qa_path', mark ? '/attendance/register' :
    '/attendance/report?startDate=2026-06-10T00%3A00%3A00&endDate=2026-06-11T23%3A59%3A59')
def id = mark ? 'g08-' + UUID.randomUUID().toString() : ''
vars.put('qa_id', id)
vars.put('qa_body', mark ? JsonOutput.toJson([
    usuario_id: '70000001',
    terminal_id: 'TERM-001',
    sede_id: '84c8a8ca-8ea4-41e9-add6-2b077bcd701a',
    fecha_hora_marca: '2026-07-15T14:00:00Z',
    id_operacion_local: id, tipo: 'entrada'
]) : '')
"""

VALIDATE = """
import groovy.json.JsonSlurper

def operation = vars.get('qa_operation')
prev.setSampleLabel(operation)
def expected = operation == 'marcacion' ? '201' : '200'
if (prev.getResponseCode() != expected) {
    prev.setSuccessful(false)
    return
}
try {
    if (!prev.getContentType().contains('application/json')) throw new IllegalStateException('Content-Type')
    def body = new JsonSlurper().parseText(prev.getResponseDataAsString())
    def valid = operation == 'marcacion'
        ? body.id_operacion_local == vars.get('qa_id') && body.usuario_id == '70000001' && body.tipo == 'entrada'
        : body instanceof List && body.size() == 500 &&
          body.every { it.total_entradas == 1 && it.total_salidas == 1 }
    if (!valid) throw new IllegalStateException('Datos de respuesta')
} catch (Exception error) {
    prev.setSuccessful(false)
    prev.setResponseMessage('Aserción fallida: ' + error.message)
}
"""


def prop(parent, name, value, kind='string'):
    ET.SubElement(parent, kind + 'Prop', name=name).text = str(value)


def component(tree, tag, gui, name):
    instance = ET.SubElement(tree, tag, guiclass=gui, testclass=tag, testname=name, enabled='true')
    return instance, ET.SubElement(tree, 'hashTree')


def add_group(parent, index, threads, ramp, delay, duration):
    group, tree = component(parent, 'ThreadGroup', 'ThreadGroupGui', f'Cohorte {index}')
    for key, value in [('on_sample_error', 'continue'), ('num_threads', threads),
                       ('ramp_time', ramp), ('delay', delay), ('duration', duration)]:
        prop(group, 'ThreadGroup.' + key, value)
    prop(group, 'ThreadGroup.scheduler', 'true', 'bool')
    loop = ET.SubElement(group, 'elementProp', name='ThreadGroup.main_controller',
                         elementType='LoopController', guiclass='LoopControlPanel', testclass='LoopController',
                         testname='Solicitudes durante la ventana', enabled='true')
    prop(loop, 'LoopController.loops', '-1')
    prop(loop, 'LoopController.continue_forever', 'false', 'bool')

    timer, _ = component(tree, 'UniformRandomTimer', 'UniformRandomTimerGui', 'Pausa de 4,5 a 5,5 segundos')
    prop(timer, 'ConstantTimer.delay', 4500)
    prop(timer, 'RandomTimer.range', 1000)

    sampler, children = component(tree, 'HTTPSamplerProxy', 'HttpTestSampleGui', 'Transacción de asistencia')
    raw = ET.SubElement(sampler, 'elementProp', name='HTTPsampler.Arguments', elementType='Arguments')
    args = ET.SubElement(raw, 'collectionProp', name='Arguments.arguments')
    arg = ET.SubElement(args, 'elementProp', name='', elementType='HTTPArgument')
    prop(arg, 'HTTPArgument.always_encode', 'false', 'bool')
    prop(arg, 'Argument.value', '${qa_body}')
    prop(arg, 'Argument.metadata', '=')
    prop(sampler, 'HTTPSampler.postBodyRaw', 'true', 'bool')
    prop(sampler, 'HTTPSampler.use_keepalive', 'true', 'bool')
    for key, value in [('domain', '127.0.0.1'), ('protocol', 'http'), ('port', '${__P(qa.port,14320)}'),
                       ('method', '${qa_method}'), ('path', '${qa_path}'), ('connect_timeout', 5000),
                       ('response_timeout', 10000), ('implementation', 'HttpClient4')]:
        prop(sampler, 'HTTPSampler.' + key, value)

    headers, _ = component(children, 'HeaderManager', 'HeaderPanel', 'Identidad QA y JSON')
    values = ET.SubElement(headers, 'collectionProp', name='HeaderManager.headers')
    for name, value in [('Authorization', 'Bearer ${__P(qa.token,FALTA_TOKEN)}'), ('Accept', 'application/json'),
                        ('Content-Type', 'application/json')]:
        header = ET.SubElement(values, 'elementProp', name='', elementType='Header')
        prop(header, 'Header.name', name)
        prop(header, 'Header.value', value)

    for suffix, label, script in [('PreProcessor', 'Preparar datos sintéticos', PREPARE),
                                  ('PostProcessor', 'Validar respuesta del producto', VALIDATE)]:
        script_element, _ = component(children, 'JSR223' + suffix, 'TestBeanGUI', label)
        prop(script_element, 'scriptLanguage', 'groovy')
        prop(script_element, 'script', script)
        prop(script_element, 'cacheKey', 'true')


def write_plan(profile, destination):
    document = ET.Element('jmeterTestPlan', version='1.2', properties='5.0', jmeter='5.6.3')
    tree = ET.SubElement(document, 'hashTree')
    plan, children = component(tree, 'TestPlan', 'TestPlanGui', profile)
    prop(plan, 'TestPlan.comments', 'Únicamente 127.0.0.1 con padrón y marcaciones sintéticas de G08.')
    prop(plan, 'TestPlan.serialize_threadgroups', 'false', 'bool')
    settings = ET.SubElement(plan, 'elementProp', name='TestPlan.user_defined_variables', elementType='Arguments')
    ET.SubElement(settings, 'collectionProp', name='Arguments.arguments')
    for index, group in enumerate(PROFILES[profile][0], 1):
        add_group(children, index, *group)
    ET.indent(document)
    ET.ElementTree(document).write(destination, encoding='utf-8', xml_declaration=True)


def monitor(pids, done, destination):
    processes = [(name, psutil.Process(pid)) for name, pid in pids.items()]
    for _, process in processes:
        process.cpu_percent()
    with destination.open('w', encoding='utf-8', newline='') as file:
        writer = csv.writer(file)
        writer.writerow(['epoch_ms', 'componente', 'cpu_pct_un_nucleo', 'memoria_rss_mib'])
        while not done.wait(5):
            for name, process in processes:
                try:
                    writer.writerow([round(time.time() * 1000), name, process.cpu_percent(),
                                     round(process.memory_info().rss / 1048576, 2)])
                except psutil.NoSuchProcess:
                    continue
            file.flush()


def summarize(jtl, profile, start_ms):
    with jtl.open(encoding='utf-8-sig') as file:
        samples = list(csv.DictReader(file))
    if not samples or set(row['label'] for row in samples) != set(TRANSACTIONS):
        raise RuntimeError('La ejecución no produjo muestras de las dos transacciones.')
    duration = max(end for _, _, end in PROFILES[profile][1])
    relative = [(int(row['timeStamp']) - start_ms, row) for row in samples]
    ranges = [('total', 0, duration)] + PROFILES[profile][1]
    results = []
    for phase, start, end in ranges:
        for label in TRANSACTIONS:
            values = [row for elapsed, row in relative if row['label'] == label and
                      (phase == 'total' or start * 1000 <= elapsed < end * 1000)]
            successes = [row for row in values if row['success'].lower() == 'true']
            latencies = sorted(int(row['elapsed']) for row in values)
            useful = sorted(int(row['elapsed']) for row in successes)
            if not values:
                continue

            def percentile(data, amount):
                return data[math.ceil(len(data) * amount) - 1] if data else None

            errors = len(values) - len(successes)
            results.append({
                'fase': phase, 'operacion': label, 'muestras': len(values),
                'errores': errors, 'error_pct': round(100 * errors / len(values), 4),
                'http': dict(Counter(row['responseCode'] for row in values)),
                'p50_ms': percentile(latencies, .5), 'p95_ms': percentile(latencies, .95),
                'p99_ms': percentile(latencies, .99), 'p95_exitosas_ms': percentile(useful, .95),
                'solicitudes_s': round(len(values) / (end - start), 3),
            })
    return results


def run(profile, output, jar, ports, pids):
    output.mkdir(parents=True, exist_ok=False)
    jmx = output / 'plan.jmx'
    jtl = output / 'muestras.jtl'
    props = output / 'temporal.properties'
    props.write_text('qa.port=' + str(ports) + '\nqa.token=' + os.environ['ASISTENCIA_QA_TOKEN'] + '\n', encoding='ascii')
    write_plan(profile, jmx)
    command = ['java', '-Xmx768m', '-jar', str(jar), '-n', '-t', str(jmx), '-q', str(props),
               '-l', str(jtl), '-j', str(output / 'jmeter.log'),
               '-Jjmeter.reportgenerator.overall_granularity=10000',
               '-e', '-o', str(output / 'html')]
    duration = max(delay + length for _, _, delay, length in PROFILES[profile][0])
    stop = Event()
    observer = Thread(target=monitor, args=(pids, stop, output / 'recursos.csv'), daemon=True)
    try:
        observer.start()
        with (output / 'consola.log').open('wb') as log:
            subprocess.run(command, stdout=log, stderr=subprocess.STDOUT, timeout=duration + 90, check=True)
        from_log = (output / 'jmeter.log').read_text(encoding='utf-8', errors='replace')
        started = next((line[:23] for line in from_log.splitlines() if 'Running the test!' in line), None)
        if not started:
            raise RuntimeError('No se detectó el inicio del plan en el registro JMeter.')
        from datetime import datetime
        start_ms = round(datetime.strptime(started, '%Y-%m-%d %H:%M:%S,%f').timestamp() * 1000)
        result = summarize(jtl, profile, start_ms)
        (output / 'resumen.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
        print(json.dumps([item for item in result if item['fase'] == 'total']), flush=True)
    finally:
        stop.set()
        observer.join(timeout=6)
        props.unlink(missing_ok=True)


if __name__ == '__main__':
    name, folder, binary, port, api_pid, db_pid = sys.argv[1:]
    run(name, Path(folder), Path(binary), int(port), {'API': int(api_pid), 'MySQL': int(db_pid)})
