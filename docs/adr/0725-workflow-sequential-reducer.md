# ADR 0725 — Sıralı akış durum makinesi

Durum: Kabul edildi

## Bağlam

Uzun yaşayan akış adımları birden çok iş, zamanlayıcı ve tekrar gönderilmiş sonuç üretebilir.

## Karar

Her adım girişinde kalıcı giriş sayacından türetilen yeni token kullanılır. Bekleme aynı token üzerinde kalır. Etkiler yalnız durum geçişinde üretilir. Özel sonuç geçişleri sırayla, ardından joker geçişler değerlendirilir.

## Sonuçlar

Eski token sonucu değişiklik yapmaz. Yasal sonuç olmadan veya giriş sınırında bitiş ayrı hata alanı ve hata etkisi üretir. İptal açık görevleri kapatır. Zaman ve ifade değerlendirmesi çağıran tarafından sağlanır.
