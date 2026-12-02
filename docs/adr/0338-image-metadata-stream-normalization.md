# ADR 0338 — Görsel metaverisini yeniden kodlamadan çıkar

Durum: Kabul edildi

## Bağlam

Yüklenen görseller konum ve cihaz ayrıntıları taşıyabilir. Piksel verisini yeniden kodlamak, özellikle büyük görsellerde bellek tüketir ve görüntüyü değiştirir.

## Karar

[ITU T.81 JPEG](https://www.itu.int/rec/T-REC-T.81/en) için APP1 ve APP13 bölümleri, taramalar arasında bulunursa da çıkarılır. Sıkıştırılmış taramada doldurulan baytlar ve yeniden başlatma işaretleri korunur. [PNG](https://www.w3.org/TR/png-3/) için `eXIf`, `tEXt`, `iTXt` ve `zTXt` parçaları CRC alanlarıyla çıkarılır. [WebP](https://developers.google.com/speed/webp/docs/riff_container) için üst düzey `EXIF` ve `XMP ` parçaları çıktıdan çıkarılır, `VP8X` bayrakları ve RIFF boyutu yeniden yazılır.

Kapsayıcı sınırları doğrulanır. Eksik son işareti, taşan parça veya açıklanan kapsayıcı dışına eklenmiş baytlar tür hatasıdır. Bu işlem piksel kodunu çözmez. Çok sayıda düzenleme ardışık olduklarında birleştirilir ve 16.384 ayrı düzenleme sınırını aşan bir kapsayıcı reddedilir.

İlk geçiş, sabit boyutlu özel aralıklarla değişen bölgeleri saptar. İkinci geçiş, aynı dosyadan yeni boyutu bilinen bir akış üretir. Değişiklik gerekmiyorsa çağıran özgün içeriği doğrudan kullanabilir.

## Sonuçlar

Korunan görüntü ve renk profili baytları korunur. Metaveriyle taşınan JPEG döndürme bilgisi de APP1 ile çıkarılır. Özgün yüklemenin özel saklama yaşam döngüsü, aktarım görevi tarafından yönetilir.
