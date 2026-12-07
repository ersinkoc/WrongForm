# ADR 0660 — Belge yanıtından basit alan önerisi çıkar

Durum: Kabul edildi

## Bağlam

Gönderiye eklenen belge belirtilen hedef alanlara değer önerebilir. Hedefin biçimini model belirleyemez, sayfalar birbiriyle çelişebilir.

## Karar

Doğrulanmış sayfa görüntülerini sırayla üretim geçidine ver. Her sayfa yalnız yayın ayarının izin verdiği hedef anahtarları döndürebilir. İlk dilim metin, sayı ve boolean değerlerini hedef katkının VLD değer şemasından geçirir. Modelin boş ya da eksik döndürdüğü değer atlanır. Aynı alan için eşleşen değerler birleşir. İki farklı değer geldiğinde alan önerilmez.

## Sonuçlar

Çıkarım yalnız incelemeye elverişli değer önerileri oluşturur. Özel depodan erişim, kayıt yaşam döngüsü ve form doğrulaması ayrı görevlerdir.
