# ADR 0474 — Chromium PDF hizmetinin istek sınırları

Durum: Kabul edildi

## Bağlam

Belge işçisi, sunucuda hazırlanan HTML'i ve özel varlıkları ayrı Chromium sürecine verir. Bir belgenin içeriği başka bir isteğe veya ağ hedefine ulaşmamalıdır.

## Karar

Hizmet `apps/renderer` içinde `@wrongform/pdf-renderer` adını kullanır. Playwright Chromium sürümü depo testleriyle aynı kilitlenir. `/pdf` paylaşılan gizli anahtarla korunur. İstek gövdesi ve kuyruk sınırlıdır. Sayfa ve bağlam her iş için ayrı açılır ve kapanır. Üretim girişi Chromium sandbox'ı açık başlatır.

HTML ve göreli varlık yolları istek içindeki bellekten sunulur. Çevrimdışı bağlam, içerik güvenlik ilkesi ve route kuralı ağ yüklemelerini engeller. JavaScript ve servis çalışanları kapalıdır. Üstbilgi ve altbilgide gömülü görseller kullanılır. İş zaman aşımında bağlam kapatılır.

`/rasterize` aynı yetkilendirmeyi, zaman aşımını ve kuyruğu kullanır. Poppler geçici, özel bir dosyada yalnız istenen PDF'yi okur. Sayfa, piksel ve çıktı sınırları uygulanır. İş bittiğinde geçici dosya kaldırılır.

## Sonuçlar

PDF HTTP ucu ve gerçek Chromium testi ilk alt göreve aittir. Raster görüntüleme, konteyner limitleri ve Compose dağıtımı ikinci alt görevde doğrulanır.
