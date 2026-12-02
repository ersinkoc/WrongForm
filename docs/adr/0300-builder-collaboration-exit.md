# ADR 0300 — İki editör ve AI için çıkış senaryosu

Durum: Kabul edildi

## Bağlam

Çıkış kapısı iki gerçek tarayıcı ve eklenti sağlayıcısının aynı kayıtlı taslakta yakınsadığını ölçer. Ayrı oturumlar ve gerçek PostgreSQL makbuzları gerekir.

## Karar

Senaryo mevcut PostgreSQL ve Chromium test altyapısına eklenir. Her koşu yeni bir veritabanı, farklı kullanıcı oturumları ve sentetik bir sağlayıcı eklentisi kullanır. Test WebSocket üzerinden eşzamanlı işlemleri aynı revizyondan sunucuya bırakır. Öneri açıkken silinen alanın reddedildiğini ve kalan seçimin kaydedilebildiğini sınar.

Tam koşu iki dakikalık düzenleme aralığını on kez ardışık uygular. Hızlı koşu yalnız geliştirme doğrulamasıdır. Son taslak, iki açık editör ve yayımlanmış sürüm karşılaştırılır.

## Sonuçlar

Kullanıcı verisi, dış sağlayıcı veya API anahtarı gerekmez. Çıkış raporu on ardışık koşunun sonucunu kaydeder.
