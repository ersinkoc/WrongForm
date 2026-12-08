# ADR 0805 — Korumalı yanıt saklama biçimi

Durum: Kabul edildi

## Bağlam

Yanıtın açık değerleri filtreleme için kalır. Hassas bölüm sıradan yanıt projeksiyonundan ayrılır ve kayıtlı kuruluş anahtarıyla açılır.

## Karar

- Yanıt deposu açık JSON, şifreli zarf ve anahtar sürümünü aynı işlemde üretir. Korunan alanı olmayan yanıt yalnız açık JSON taşır.
- Yetkili okuma, eski veriyi veya zarfı özgün form yayınına göre birleştirir. Olay projeksiyonu şifreli yaprakları sabit işaretle gösterir ve tekrar satırlarını korur.
- Saklama yardımcı katmanı, yanıt ve anahtar kaydını aynı PostgreSQL işleminde sınar. Normal yazım ve okuma yollarına bağlama sırasında ilgili yetki, e-posta teslimi ve eski kayıtların geçişi ayrı görevlerde kapsanır.

## Sonuçlar

Saklama biçimi kuruluş ve yanıt kimliğine bağlıdır. Olaylar şifreli bölümü sabit işaretlerle temsil edebilir.
