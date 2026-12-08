# ADR 0872 — SCIM grup kaynak uçları

Durum: Kabul edildi

## Bağlam

SCIM, kullanıcılarla birlikte grup ve üye ilişkilerini de standart kaynak olarak sunar.

## Karar

Grup uçları kullanıcı uçlarının hizmet belirteci, hız bütçesi, gövde sınırı ve işlem kapsamını kullanır. Kimlikler kuruluş kapsamında çözülür. Keşif grup protokolü hazır olduğunda Group kaynağını bildirir.

## Sonuçlar

Dizin istemcileri grup ve üye ilişkilerini aynı API ile yönetir. Çapraz kuruluş okumaları bulunamadı yanıtı verir ve geçersiz üye değişiklikleri tek işlemde geri alınır.
