# 0112 — Faz 1 CI doğrulama işleri

Durum: Kabul edildi

## Bağlam

Tek CI işi bütün tarayıcıları kurup kaynak, paket ve veritabanı kontrollerini sırayla çalıştırıyordu. Üretim Compose testi yerelde ayrı bir komut olarak kalmıştı.

## Karar

- Kaynak ve paket, izomorfik motor, PostgreSQL ve üretim Compose kontrollerini bağımsız GitHub Actions işlerine bağla.
- Her iş için 15 dakikalık çalıştırma sınırı koy. Kapsamlı kaynak doğrulamasını iki Vitest worker ile çalıştır. Birim, PostgreSQL ve dağıtım işleri Chromium kurar. İzomorfik iş üç tarayıcıyı kurar.
- Mevcut `verify` adıyla bütün işlerin sonucunu denetle. Sonuçların her biri `success` olunca kontrol geçer.
- Mevcut action sürümlerini doğrulanmış commit özetleriyle kullan. pnpm kuran işler ortak bağımlılık kurulum adımını paylaşır.

- İlk taslak inceleme sırasında ölçüm, `p1-t16a-http-temeli` görev dalına yapılan push ile de tetiklenebilir.

## Sonuçlar

CI, temiz Compose kurulumunu tarayıcıdan ilk hesap ve MFA girişiyle denetler. Dağıtım yeniden başlatıldığında giriş yeni bir tarayıcı oturumunda tekrarlanır. Uçtan uca 15 dakika hedefi barındırılan CI çalıştırmasının süresiyle doğrulanır.
