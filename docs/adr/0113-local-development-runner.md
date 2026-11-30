# 0113 — Yerel geliştirme çalıştırıcısı

Durum: Kabul edildi

## Bağlam

`pnpm dev:services` test veritabanını başlatıyor. `pnpm dev` için arayüz, API ve worker arasında tanımlı bir başlangıç ve yeniden yükleme akışı gerekiyor.

## Karar

- API ve worker mevcut `wrongform serve` komutuyla başlar. Geliştirme ve dağıtım, migration ve rol hazırlama kodunu paylaşır.
- Vite 5173 portunda yönetim arayüzünü izler ve API ile eklenti varlıklarını 3000 portundaki sunucuya iletir. Dinleyiciler loopback adresine bağlıdır.
- Turborepo sunucu bağımlılıklarını yeniden derler ve sunucu işlemini yeniler.
- Geliştirme Postgres'i ayrı Compose projesinde ve 5433 portundadır. Anahtarlar ve ayarlar çalışma ağacının dışında, kullanıcı durum dizininde kalıcıdır.

## Sonuçlar

İlk yönetici normal tarayıcı sihirbazından oluşturulur. Çalıştırıcı kapanınca yerel Postgres verisi sonraki oturum için kalır. Runtime geliştirme yolu ilgili fazda eklenir.
