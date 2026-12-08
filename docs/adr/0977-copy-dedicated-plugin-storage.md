# ADR 0977 — Kuruluş eklenti depolamasını özel hedefe kopyalama

Durum: Kabul edildi

## Bağlam

Kuruluşun eklenti depolaması çevrimdışı taşıma sırasında hedefe aktarılır. Çekirdek tarafından oluşturulan KV şeması kuruluş anahtarı, metin satır anahtarı, JSON değeri ve tam zaman damgası taşır.

## Karar

`copy-plugin-storage --offline` paylaşılan kaynak ile ayrılmış hedefi denetler. Kaynak uygulama rolü ve kaynak platform rolü aynı fiziksel veritabanına bağlanır. İki tarafın migration ve canlı taşıma katalogları eşleşir. Kaynak anlık görüntüsü ve hedef işlemi uygulama rolünü ve kesin kuruluş eşitliğini kullanır. Seçim, `kernel:kv-v1` migration kaydıyla tanınan tabloları kapsar.

Anahtara göre küçük gruplar PostgreSQL JSON metniyle taşınır. Hedefte mevcut eş kayıt kabul edilir. Farklı veya fazla kayıt, başka kuruluşa ait hedef kayıt ya da veri erişim hatası bütün hedef işlemini geri alır. Kuruluş satırı ve hedef sahiplik satırı işlem sırasında kilitlenir.

## Sonuçlar

Kurulum, yazan süreçleri bakım penceresinde durdurur. Komut yeni yönlendirme uygulamaz ve kaynağı silmez. Hedefteki doğrulanmış satır sayıları eklenti bazında raporlanır.
