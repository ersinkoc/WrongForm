# 0130 — TOTP kurulum başlangıcının denetim kaydı

Durum: Kabul edildi

## Bağlam

TOTP kurulum isteği bekleyen faktör yazabiliyor. Denetim kaydı doğrulama aşamasında başlıyordu.

## Karar

Bekleyen faktörün ilk yazımı ve değiştirilmesi, hesap kilidi altında `auth.mfa.enrollment_started` platform kaydını aynı işlemde yazar. Satır, hesap kimliğini aktör olarak, oturum kimliğini özne olarak ve `totp` yöntemini veri olarak saklar. Geçerli bekleyen faktörün aynı oturuma tekrar verilmesi ek kayıt üretmez.

## Sonuçlar

Yazım hatasında önceki faktör ve denetim geçmişi korunur. Başlangıç, tamamlama ve doğrulama ayrı olaylar olarak izlenebilir.
