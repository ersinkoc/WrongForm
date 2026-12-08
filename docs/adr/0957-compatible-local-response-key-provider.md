# ADR 0957 — Mevcut yanıt zarflarıyla uyumlu yerel anahtar sağlayıcısı

Durum: Kabul edildi

## Bağlam

Standart dağıtım yerel KMS sağlayıcısını içerir. Ortak veritabanına farklı uygulama sürümleri ve bakım komutları erişebildiği için yerel sağlayıcı mevcut yanıt anahtarlarını okuyup aynı biçimde yazmalıdır.

## Karar

Sunucu, hazır ve güvenilir `kms-local/local` eklentisini seçer. Anahtar halkası mevcut sürümün türetilmiş 32 baytlık sarma anahtarını ve doğrulama için gerekli kuruluş ile DEK sürümünü verir. Sağlayıcı uyumluluk kipinde `master:vN` referansını, AES-GCM bayt düzenini ve doğrulama verisini korur. Sağlayıcı yüklenmemişse kurulumun yerel anahtar halkası kullanılır. Seçilen sağlayıcı hatası işlemi durdurur.

## Sonuçlar

Önceki sunucu ve çevrimdışı bakım komutları yeni yerel zarfları açabilir. Sağlayıcıya ana anahtar, dosya veya ağ erişimi gerekmez.
