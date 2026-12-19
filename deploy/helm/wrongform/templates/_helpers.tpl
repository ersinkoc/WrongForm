{{- define "wrongform.labels" -}}
app.kubernetes.io/name: {{ .Chart.Name }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{- define "wrongform.podSecurityContext" -}}
runAsNonRoot: true
runAsUser: 1000
runAsGroup: 1000
fsGroup: 1000
seccompProfile:
  type: RuntimeDefault
{{- end -}}

{{- define "wrongform.containerSecurityContext" -}}
allowPrivilegeEscalation: false
readOnlyRootFilesystem: true
capabilities:
  drop: [ALL]
{{- end -}}

{{- define "wrongform.workerProbe" -}}
exec:
  command:
    - node
    - -e
    - |
      const socket = require('node:net').createConnection('\0wrongform-worker-ready')
      socket.on('connect', () => socket.destroy())
      socket.on('error', () => { process.exitCode = 1 })
periodSeconds: 2
{{- end -}}

{{- define "wrongform.rendererProbe" -}}
{{- if . -}}
exec:
  command:
    - node
    - -e
    - |
      const { get } = require('node:https')
      const { readFileSync } = require('node:fs')
      const request = get({ host: '127.0.0.1', port: 3000, path: '/healthz', servername: 'renderer',
        ca: readFileSync('/run/wrongform-renderer-trust/ca.crt'), rejectUnauthorized: true, timeout: 1500 }, response => {
        response.resume()
        if (response.statusCode !== 200) process.exitCode = 1
      })
      request.on('timeout', () => request.destroy(new Error('Renderer health probe timed out')))
      request.on('error', () => { process.exitCode = 1 })
timeoutSeconds: 2
{{- else -}}
httpGet: { path: /healthz, port: http }
{{- end -}}
{{- end -}}
