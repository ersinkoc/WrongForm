# ADR 0800 — Hassas yanıt verisinin şifreleme zarfı

Durum: Kabul edildi

## Bağlam

Yanıtın hassas alanları kuruluş başına sürümlü bir veri anahtarı ile korunur. Kurulum anahtarının rolü veri anahtarını sarmalamaktır.

## Karar

- AES-256-GCM zarfı sürüm baytı, rastgele 96 bit nonce, 128 bit doğrulama etiketi ve şifreli gövde taşır. Kodlayıcı mevcut sır şifrelemesiyle ortak kriptografik işlemleri kullanır.
- Veri anahtarı, yerel master sürümüyle HKDF kullanılarak türetilen ayrı bir sarmalama anahtarıyla ve kuruluş ile veri anahtarı sürümüne bağlı kanıtla sarılır.
- Yanıt değerleri tek doğrulanmış JSON nesnesidir. Bağlı veri kuruluş kimliğini, yanıt kimliğini ve veri anahtarı sürümünü kapsar. Doğrulama veya biçim hatası genel ürün hata koduna dönüşür.

## Sonuçlar

Aynı yanıtın yeniden yazımı yeni nonce kullanır. Eski sarmalama anahtarı erişilebilirken kayıtlı veri anahtarı yeni master sürümüne tekrar sarılabilir.
