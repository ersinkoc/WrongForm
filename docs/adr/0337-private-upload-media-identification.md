# ADR 0337 — Tamamlanmış özel yüklemelerin içerik türünü saptama

Durum: Kabul edildi

## Bağlam

Tarayıcının MIME beyanı ve dosya adı istemci tarafından belirlenir. Bir dosyanın tamamını belleğe almak, izin verilen 2 GiB üst sınırıyla bağdaşmaz.

## Karar

Sunucu tamamlanan yüklemeyi ölçülü bayt aralıklarıyla okur. Tür tanımada [MIME imzaları](https://mimesniff.spec.whatwg.org/#matching-an-image-type-pattern), [WebP kapsayıcısı](https://developers.google.com/speed/webp/docs/riff_container) ve [ISO BMFF `ftyp` markaları](https://mp4ra.org/registered-types/brands) kullanılır. HEIC için HEVC uyumluluğu gösteren marka gerekir. SVG görsel alanına giremez.

Desteklenen türü belirten uzantı ve genel olmayan MIME beyanı saptanan türe uyar. Karşılığı bilinmeyen ekler özel `application/octet-stream` olarak kabul edilebilir. Tanınan MIME veya uzantı iddiası için içerik imzası zorunludur. Gerçek OOXML için genel ZIP beyanı uyumlu sayılır. Bir görsel alanına yalnız saptanan raster içerik girer.

OOXML için tek diskli klasik ZIP merkez dizini, en fazla 4 MiB ve 10.000 giriş okunur. `[Content_Types].xml` ve tek bir bilinen ana belge girişi aranır. Sınırlara uymayan arşivler genel ZIP türünde kalır. Arşiv açılmaz ve arşiv adlarından depolama yolu üretilmez.

## Sonuçlar

JPEG adıyla gönderilen PDF reddedilir. Saptama, görüntü metaverisi temizliği ve tarama öncesi yapılan bir tür kontrolüdür. Dosya boyutu bellekte tutulan veri miktarını belirlemez.
