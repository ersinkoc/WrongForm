# ADR 0614 — Türetilmiş yanıt analizinin veri yaşam döngüsü

Durum: Kabul edildi

## Bağlam

Özet, belge çıkarımı ve sınıflandırma sonucu bir yanıta ait bilgiler içerebilir. Yanıtın yasal silinmesi veya anonimleştirilmesi, erişilebilir analiz sonucunda kalan veriyi de kapsamalıdır.

## Karar

Mevcut kalıcı silme ve anonimleştirme akışları yalnız aynı kuruluş ve yanıta ait `submission_insights` kayıtlarını aynı veritabanı işlemi içinde kaldırır. Arşivleme ve geri alınabilir silme analizi değiştirmez. Kota, model denemesi ve kişisel veri içermeyen denetim üstverisi korunur.

## Sonuçlar

Kuruluş ve yanıt kimliklerinden oluşan yabancı anahtar kalıcı silmeyi kapsar. Anonimleştirme tetikleyicisi analizleri temizler. Yeni kayıt ekleme aynı yanıtı paylaşım kipinde kilitler ve anonimleştirilmiş yanıtı reddeder. Bir işlem başarısız olursa yanıt ve analiz birlikte önceki durumlarına döner.
