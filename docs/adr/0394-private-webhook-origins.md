# ADR 0394 — Özel ağda webhook hedefleri

Durum: Önerildi

## Bağlam

Bazı self-hosted kurulumlarda webhook alıcıları özel ağdadır. Genel ağ dışına gönderim için WrongForm AGENTS.md §6 uyarınca insan onayı gerekir.

## Karar

Onaylanırsa kurulum operatörü özel ağdaki bir HTTPS origin'i izin verilen kesin IP adresleriyle birlikte tanımlar. DNS sonucu bu adreslerle sınırlandırılır. TLS ve IP sabitlemesi uygulanır. Yerel döngü, link-local, metadata ve ayrılmış adreslere gönderim kapalı kalır.

## Sonuçlar

Özel hedef yalnız operatör seçimiyle kullanılabilir. Boş liste genel HTTPS taşımasını kullanır.
