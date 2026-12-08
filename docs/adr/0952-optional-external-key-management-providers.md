# ADR 0952 — İsteğe bağlı uzak KMS sağlayıcıları

Durum: Önerildi

## Bağlam

Kuruluşun kendi anahtarını kullanması, kurulum içindeki varsayılan yerel anahtar yönetimine alternatif bir sağlayıcı gerektirir.

## Öneri

AWS KMS ve HashiCorp Vault Transit, kurulum yöneticisinin açıkça yetkilendirdiği isteğe bağlı sağlayıcılardır. AWS bağlantısı seçili bölgenin standart KMS HTTPS adresine gider. Vault bağlantısı kurulum yöneticisinin sabitlediği HTTPS uçla sınırlıdır. Yetki yalnız seçili anahtarla veri anahtarı sarma ve açmayı kapsar. Doğrulamalar sentetik verilerle ve yerel sınama ortamında yürür.

## Sonuçlar

Uzak sağlayıcı seçimi AGENTS.md §6 insan onayını bekler.

- [AWS KMS bağlamı](https://docs.aws.amazon.com/kms/latest/developerguide/encrypt_context.html)
- [Vault Transit API](https://developer.hashicorp.com/vault/api-docs/secret/transit)
