# ADR 0970 — Özel kuyruk metriği dinleyicisi

Durum: Kabul edildi

## Bağlam

Worker ölçekleme bağdaştırıcısı hazır iş sayısına ihtiyaç duyar. Bu ölçüm, genel API trafiğinden veya kuruluş verilerinden ayrı tutulmalıdır.

## Karar

API isteğe bağlı ikinci bir portta yalnız `GET /metrics` sunar. Port ve özel token dosyası birlikte yapılandırılır. Yetkili yanıt, duraklatılmamış kuyrukların toplam hazır iş sayısını `wrongform_jobs_ready` ölçümü olarak verir. Helm ayrı Service üzerinden erişim sağlar. NetworkPolicy bunu kurulum sahibinin belirlediği namespace ve pod etiketleriyle sınırlar. İstenen ServiceMonitor aynı Secret anahtarından Bearer kimliği alır.

## Sonuçlar

Varsayılan kurulum metrik portu açmaz. İzleme bağdaştırıcısı aynı kurulumu ölçen API podları arasındaki en büyük değeri kullanabilir. Ölçümde kuruluş kimliği, kuyruk adı ve iş içeriği bulunmaz.
