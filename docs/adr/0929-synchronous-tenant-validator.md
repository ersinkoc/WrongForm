# ADR 0929 — Kuruluşun eşzamanlı alan doğrulayıcısı

Durum: Kabul edildi

## Bağlam

Kuruluşun doğrulama betiği tarayıcı ve sunucuda aynı alanı aynı kuralla denetlemelidir. Gönderim hataları, betiğin aldığı alan değerini yeniden dışarı taşımamalıdır.

## Karar

Doğrulayıcı kimliği `tenant/<ad>` biçimindedir. Yalıtılmış çağrının `args` değeri `{ value, params }` nesnesidir. Bağdaştırıcı `true` sonucunu kabul, `false` sonucunu doğrulama reddi olarak işler. Başka sonuç, süre aşımı veya betik hatası sabit bir çalışma hatası üretir. Mesaj yayımlanmış doğrulama kuralının çevirisinden veya sabit uygulama mesajından gelir. Betik sonucu ve alan değeri hata ile taşınmaz.

## Sonuçlar

Mevcut QuickJS bellek, süre ve girdi sınırları kullanılır. Kuruluş betikleri özel yayımlanmış sürüme bağlandığında aynı doğrulayıcı iki ortamda çalışabilir.
