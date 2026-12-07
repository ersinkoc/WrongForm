# ADR 0614 — Türetilmiş yanıt analizinin veri yaşam döngüsü

Durum: Önerildi

## Bağlam

Özet, belge çıkarımı ve sınıflandırma sonucu bir yanıta ait bilgiler içerebilir. Yanıtın yasal silinmesi veya anonimleştirilmesi, erişilebilir analiz sonucunda kalan veriyi de kapsamalıdır.

## Karar

Onay verilirse mevcut kalıcı silme ve anonimleştirme akışları yalnız aynı kuruluş ve yanıta ait `submission_insights` kayıtlarını aynı veritabanı işlemi içinde kaldırır. Arşivleme ve geri alınabilir silme analizi değiştirmez. Kota, model denemesi ve kişisel veri içermeyen denetim üstverisi korunur.

## Sonuçlar

Bir işlem başarısız olursa yanıt ve analiz aynı durumda kalır. Yeni silme davranışı insan onayı gerektirir. O zamana kadar kalıcı analiz depolaması açılmaz.
