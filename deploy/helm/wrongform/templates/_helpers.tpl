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
