# ADR 0284 — Kuruluş AI ayarları ve bağlantı denetimi

Durum: Kabul edildi

## Bağlam

Kuruluşun etkin model seçimi ve sağlayıcı anahtarı ayrı depolarda durur. Kullanıcı bu seçimi, bağlantıyı ve aylık kapasiteyi kuruluş ayarlarında görmeli.

## Karar

Kuruluş ayarı geçerli ETag ile güncellenir. Etkin katkı seçilebilir ve seçim kaldırılabilir. İzinli anahtar yazımı eklentide bildirilmiş sır olarak aynı transaction'da tamamlanır. Sırrı yazmak için `plugins:manage` gerekir. Eklenti etkinliği mevcut eklenti yönetimi üzerinden değişir.

Bağlantı denetimi kaydedilen sağlayıcının model listesini okur. Model üretimi ve token rezervasyonu yapmaz. İstemci iptali ve 15 saniyelik sınır sağlayıcı ağ çağrısına iletilir.

## Sonuçlar

Aylık kullanım UTC dönemi ve plan sınırı ile gösterilir. İstemci model ve anahtar durumunu alır. Anahtar değeri ve sağlayıcı hata gövdesi yanıta girmez.
