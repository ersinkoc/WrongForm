# ADR 0478 — Yanıtın baskı modeli

Durum: Kabul edildi

## Bağlam

Belge üretimi sırasında formun yeni yayını olabilir veya özgün oturum kaydı artık bulunmayabilir. Kural motoruna verilen bağlam çıktıdaki alanları ve sayfaları etkiler.

## Karar

Yanıt, kuruluş ve form kapsamındaki özgün yayınından okunur. Aynı yayın eklentilerinin kurulu ve kullanılabilir olması gerekir. Model, kaydedilmiş değerleri, oturumun zaman sabitini, dilini ve bağlamını kullanır. Oturum bulunamazsa yanıtın oluşturulma anı, kaydedilmiş yanıt dili ve boş oturum bağlamı kullanılır. Durum etiketi özgün yayın şemasından çözülür.

Model oluşturma sırasında kural motoru yeniden çalıştırılır ve sihirbaz rotası işaretlenir. Uzak sağlayıcı çağrısı yapılmaz. Silinmiş ve anonimleştirilmiş yanıtlarda model kurulmaz.

## Sonuçlar

Belge işçisi yeni yayınla değişmiş alanları yanlışlıkla kullanmaz. Kaydedilmiş yanıtın değerleri, uzak kaynak tekrar okunmadan baskı bileşenlerine iletilir.
