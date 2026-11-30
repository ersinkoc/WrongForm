# 0109 — Docker çalışma zamanı imajı ve Compose

Durum: Kabul edildi

## Bağlam

İlk self-hosted dağıtım tek bir çalıştırılabilir imaj, kalıcı PostgreSQL ve hazır yönetim derlemesi gerektirir.

## Karar

Docker build derlemeden sonra `pnpm deploy --prod` ile bağımsız çalışma zamanı ağacını taşır. Çekirdek eklentiler sürüm ve izin listesi kilitli olarak gelir. Uygulama ve kurulum yardımcıları Node kullanıcısı ile çalışır.

Compose başlangıç servisleri ilk açılışta ayrı kalıcı volume'larda rastgele sırlar üretir. Kurulum servisi migration'ları ve doğrudan PostgreSQL giriş rollerini hazırlar, sonra mevcut `serve` komutuna salt okunur JSON dağıtım ayarı verir. PostgreSQL host portu yayınlamaz. Mailpit bir Compose profilidir.

## Sonuçlar

Aynı imaj API, worker ve birleşik modda çalışır. Yeniden başlatma PostgreSQL volume'unu ve kurulum anahtarlarını kullanır. Tarayıcı kurulum sihirbazı P1-T24 kapsamındadır.
