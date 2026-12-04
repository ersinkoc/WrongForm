# ADR 0472 — Yayımlanan yanıt saklama kuralını uygula

Durum: Kabul edildi

## Bağlam

Kuruluşlar formlarına farklı saklama süreleri uygular. Bir süre dolduğunda anonimleştirme ve kalıcı silme farklı sonuçlar üretir.

## Karar

Günlük iş yalnız etkin yayında açıkça tanımlanan `settings.retention` kuralını uygular. Süre gönderim zamanından itibaren UTC cinsinden tam günlerle ölçülür. İş yazmadan önce etkin yayını, kuralı, kuruluşu ve sürenin dolduğunu tekrar doğrular.

`anonymize` eşleşen yanıtlar için ADR 0471 kapsamını kullanır. `delete` süresi dolan yanıtı, doğrudan ilişkili kişisel kayıtları, özel ekleri ve o yanıta ait belgeleri kalıcı kaldırır. Tekrarlar aynı kayıtları güvenli biçimde tamamlar. İş kaydı ve kişisel içerik içermeyen denetim izi saklanır.

Saklama işi `core.retention.responses` kuyruğunda her gün 06.00 UTC çalışır. Taslak geçmişi kendi zamanlamasını kullanır. Bir saklama işlemi başladığında yanıt ve ilgili dosyalar atomik olarak anonimleştirilir veya erişime kapatılır. Dosya deposunun onayından sonra kalıcı silme tamamlanır. Önceden hazırlanmış arşivler kendi politikalarına tabidir.

## Sonuçlar

Form düzenleyicisinin Doldurma ayarlarında süre ve eylem seçilir. Yayımlama öncesi kuralın mevcut yanıtlara da uygulanacağı gösterilir. İlk işlem etkin yayına göre kaydedilir. Kesinti sonrası aynı kayıt ve dosyalarda devam edilir.
