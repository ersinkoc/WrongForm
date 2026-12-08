# ADR 0767 — Alındı e-postasında takip bağlantısı

Durum: Kabul edildi

## Bağlam

Takip bağlantısı makbuzda görülüyor. Doğrulanmış kişi, mevcut alındı e-postasından aynı sayfayı açabilmeli.

## Karar

Takip anahtarı yalnız doğrulanmış ve alındı e-postası etkin kişiye gönderilir. Sunucu aynı anahtarı teslim sırasında üretir, kayıtlı özetle eşleştirir ve kurulumun geçerli adresindeki takip yolunu oluşturur.

## Sonuçlar

Metin ve HTML alındı e-postası aynı bağlantıyı içerir. Ham anahtar, alındı olayı ve teslim denetim izi içinde yer almaz.
