# 0134 — Geri alınabilir form düzenleme işlemleri

Durum: Kabul edildi

## Bağlam

Form düzenleme işlemleri istemci, sunucu ve undo geçmişinde aynı biçimde yürür. Sayfa veya değişken silindiğinde ters işlem, içerik ve sırayı geri getirebilmelidir.

## Karar

- Sayfa ekleme, geri alma sırasında sayfanın node ağacını taşıyabilir. Değişken ekleme önceki konumu taşıyabilir. Taşıma hedefi kaynak çıkarıldıktan sonraki dizindir.
- Node, sayfa ve form alanları `set` ve `unset` ile düzenlenir. Ters işlem değişen yola veya oluşturulan ilk eksik nesneye uygulanır. Şema alanları, etkilenen tipin doğrulayıcısıyla denetlenir.
- İşlem zarfı JSON verisi taşır. Yapısal denetim referansları, anahtar kapsamını ve çeviri varsayılanını doğrular. Başarılı işlemde değişmeyen şema dalları paylaşılır.
- Tip sürümü kayıt defteri çağırandan sağlanır. Props düzenleme ve tip değiştirme kayıtlı şema ister. Şeması yüklü bir tipin yeni node verisi kendi props kuralıyla doğrulanır. Bilinmeyen tiple ilişkili genel node verisi içe alınabilir.

## Sonuçlar

İleri ve ters işlemler aynı doğrulamadan geçer. Taslak ve eşzamanlı düzenleme servisleri ortak işlem biçimini kullanır.
