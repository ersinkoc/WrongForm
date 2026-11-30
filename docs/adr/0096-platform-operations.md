# 0096 — Platform kuyruk ve sağlık işlemleri

Durum: Kabul edildi

## Bağlam

Platform yöneticileri kuyruk kapasitesini ve kalıcı olay hatalarını inceler. Bir operatör yeniden deneme isteğinin kimliğini ve sonucunu izleyebilmelidir.

## Karar

Kuyruk görünümü pg-boss adaptöründen izleme sayaçlarını okur. Dead görünümü olay teslimi üstverisini okur. Her görünüm ayrı cursor taşır. HTTP üzerinden yeniden deneme yalnız dead olay tesliminde nesil açar ve aynı transaction'da `job.retry_requested` olayı yazar.

Ayrıntılı sağlık ucu var olan `@oxog/health` kontrollerini ve eşzamanlı yürütümü paylaşır. Platform uçları doğrulanmış MFA ve yazımda CSRF ister.

## Sonuçlar

Kuyruk girdileri, olay verisi, ham hata metinleri ve bağlantı bilgileri HTTP yanıtına girmez. Yarışan yeniden denemeler yalnız bir nesil ve bir denetim olayı üretir.

[pg-boss kuyruk API'si](https://pgboss.io/api/queues#getqueues-names-options)
