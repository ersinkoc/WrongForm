# 0124 — HTTP sunucusundan OTLP telemetrisi

Durum: Kabul edildi

## Bağlam

Dağıtım ayarındaki `telemetry.otlpEndpoint`, Faz 1 HTTP iz ve metriklerini bir OpenTelemetry toplayıcısına göndermek içindir.

## Karar

- Sunucu OTLP/HTTP JSON kullanır. Dağıtım adresine `v1/traces` ve `v1/metrics` eklenir. Bir sinyalin tam yolu verilirse diğer sinyal aynı taban yolu kullanır.
- Toplayıcı, veritabanı gibi kurulum operatörünün seçtiği altyapıdır. Bağlantı yalnız sabit ayara gider, yönlendirme izlemez. Tenant veya eklenti girdisi gönderim adresini değiştiremez.
- HTTP sınırı `wf.http.<operationId>` span'ları ve saniye cinsinden `http.server.request.duration` histogramı üretir. Öznitelikler yöntem, varsa sabit rota şablonu, durum ve 5xx hata sınıfıyla sınırlıdır. İz kimliği yerelde üretilir.
- Süreç başına en fazla 256 bekleyen gözlem tutulur. Parti en çok saniyede bir gönderilir. İki saniyelik ağ süresi, tek uçuşta parti ve sınırlı tampon sayesinde toplayıcı sorunu istekleri bekletmez. Başarısız partiler atılır, genel bir uyarı kaydedilir. Kapanış bekleyen partiyi gönderir.

## Sonuçlar

Ayar olmadığında toplayıcı bağlantısı ve zamanlayıcı açılmaz. Worker HTTP telemetrisi üretmez. Ham URL, başlık, gövde, tenant verisi ve sırlar aktarıma dahil değildir.

[OTLP/HTTP](https://opentelemetry.io/docs/specs/otlp/) · [HTTP metrikleri](https://opentelemetry.io/docs/specs/semconv/http/http-metrics/)
