# ADR 0802 — Kuruluş yanıt anahtarlarını sakla

Durum: Kabul edildi

## Bağlam

Yanıtlar veri anahtarının sürümüyle açılır. Birden fazla işçi ilk anahtarı aynı anda isteyebilir ve yeni anahtar etkinleştirilirken önceki kayıtlar okunmaya devam eder.

## Karar

- Kuruluşun sarılı veri anahtarları core.encryption_keys tablosunda tutulur. Sürüm kuruluş içinde artar ve bir sürüm etkin kalır. Veritabanına sarılı bayt ve sarmalama başvurusu yazılır.
- İlk oluşturma ve rotasyon aynı kuruluş işlem kilidini kullanır. Yazım anahtarı alan işlem etkin satırı paylaşım kilidiyle okur.
- Rotasyon eski anahtarı emekli olarak işaretler. Okuma, yanıtın kaydettiği sürümü ve kuruluş kapsamını kullanır.

## Sonuçlar

Eşzamanlı ilk yazımlar tek anahtarı paylaşır. Geri alınan işlem veri anahtarını ve etkin sürüm seçimini birlikte geri alır.
