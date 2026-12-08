# ADR 0868 — SCIM kullanıcı HTTP uçları

Durum: Kabul edildi

## Bağlam

Dizin istemcisi standart kullanıcı uçları üzerinden kuruluş üyeliğini sağlamak ve kapatmak ister.

## Karar

SCIM Bearer ile Users liste, ayrıntı, oluşturma, değiştirme, yama ve kapatma uçlarını sun. Kuruluş dışı kimliği görünmez kıl. Yazımda kuruluş ve belirteç kilidi, üyelik, oturum iptali ve denetim aynı işlemde kalır. İstek gövdesini sınırlı oku. Doğrulama ve iş durumu hatalarını SCIM hata şemasına eşle.

## Sonuçlar

Keşif gerçek Users uçlarını tanımlar. Hizmet belirteci normal WrongForm hesap oturumu oluşturmaz.
