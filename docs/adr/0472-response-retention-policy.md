# ADR 0472 — Yayımlanan yanıt saklama kuralını uygula

Durum: Önerildi

## Bağlam

Kuruluşlar formlarına farklı saklama süreleri uygular. Bir süre dolduğunda anonimleştirme ve kalıcı silme farklı sonuçlar üretir.

## Karar

Günlük iş yalnız etkin yayında açıkça tanımlanan `settings.retention` kuralını uygular. Süre gönderim zamanından itibaren UTC cinsinden tam günlerle ölçülür. İş yazmadan önce etkin yayını, kuralı, kuruluşu ve sürenin dolduğunu tekrar doğrular.

`anonymize` eşleşen yanıtlar için ADR 0471 kapsamını kullanır. `delete` süresi dolan yanıtı, doğrudan ilişkili kişisel kayıtları, özel ekleri ve o yanıta ait belgeleri kalıcı kaldırır. Tekrarlar aynı kayıtları güvenli biçimde tamamlar. İş kaydı ve kişisel içerik içermeyen denetim izi saklanır.

## Sonuçlar

Formda yayımlanan süre ve açık eylem seçimi işin kapsamını belirler. Kalıcı işlemler için insan kararı beklenir.
