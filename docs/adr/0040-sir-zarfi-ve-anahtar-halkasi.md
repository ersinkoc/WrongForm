# 0040 — Sır zarfı ve anahtar halkası

Durum: Kabul edildi

## Bağlam

Yeni master anahtarla yazım yapılırken eski kayıtlar okunabilmeli. Şifreli kayıt doğru tenant, eklenti ve sır adıyla doğrulanmalı.

## Karar

Aktif ve eski master anahtarlar sürümle tanımlanır. HKDF-SHA-256 ile türetilen AES-256-GCM anahtarını rastgele nonce ile kullan. Tenant, sahip, ad ve sürümleri doğrulama verisine ekle. Veritabanı satırı anahtar sürümünü taşır. SDK erişimi manifest bildirimi, kurulum onayı ve tenant kapsamını denetler.

## Sonuçlar

Yeni yazımlar etkin anahtarı kullanır. Eski sürüm halkada tutulduğu sürece mevcut sır okunur. Anahtarlar ve düz metin veritabanı hata ayrıntılarına veya log'a yazılmaz.
