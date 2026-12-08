# ADR 0882 — Korunan yanıtların salt okunur incelemesi

Durum: Kabul edildi

## Bağlam

Eski kayıtların mühürlendiği kurulumlarda operatör açık hassas değer kalıp kalmadığını yanıt içeriğini dışarı çıkarmadan ölçebilmelidir.

## Karar

Kurulum komutu seçilen kuruluşta yanıtın özgün yayın şemasını ve mevcut açık değerlerini sınırlı bir grupta okur. Yeni yazımların kullandığı ayrıştırma kuralıyla hassas projeksiyonu tanır. Mührü bekleyenleri ve mührü varken açık değer taşıyanları sayar. Şifreleme anahtarı gerekmez. Rapor yalnız sayıları ve sonraki grubun imlecini taşır.

## Sonuçlar

Operatör mühürlemeden önce ve sonra aynı kapsamı inceleyebilir. Komut gerçek yanıt değerlerini görüntülemez ve veritabanına yazmaz.
