# ADR 0570 — Teşekkür ekranında PDF indirme eylemi

Durum: Kabul edildi

## Bağlam

Formu dolduranın teşekkür ekranında başka bir hesap açmadan kendi PDF belgesine ulaşması gerekir.

## Karar

Ekran yalnız kabul yanıtı belge işi bildirdiğinde durum sorgular. Hazırlanırken durum görünür, hazır olduğunda indirme düğmesi açılır. Düğme aynı oturum belirteciyle imzalı PDF’yi alır ve dosyayı tarayıcıya kaydettirir. Ekran kapanınca istek iptal edilir. Kesilen sorgu kullanıcı eylemiyle tekrar başlar.

## Sonuçlar

İndirme form yanıtının kaydedilmesinden bağımsızdır. Kullanıcı onay metnini ve yanıt numarasını bekleme sırasında da görür.
