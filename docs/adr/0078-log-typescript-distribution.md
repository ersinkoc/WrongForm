# 0078 — Log TypeScript dağıtımı

Durum: Kabul edildi

## Bağlam

Sunucu ve `ctx.log`, `@oxog/log` ile bağlamlı JSON log üretir. npm'deki `1.0.0` ve `1.0.1` paketleri çalışma zamanı girişlerini içeriyor. Paket manifestinde gösterilen TypeScript bildirimleri iki tarball'da da eksik.

`@oxog/pigment@1.0.2` yayımlanmış arşivde bulunmayan ESM yollarına işaret ediyor. Log ve Pigment'in CommonJS çıktıları da yalnız ESM girişi sunan `@oxog/plugin@1.0.3` ile derleme sırasında çözülmeli.

Log'un taşıma filtresi `node` ve `browser` beklerken çalışma ortamının `development`, `test` veya `production` adını alıyordu. Yerel düzeltme taşıma seçimini çalışma zamanı türüne bağladı.

## Karar

Log paketinin ana giriş, `plugins` ve `transports` alt girişleri için ESM ve CommonJS tip bildirimlerini yayımlaması istenir. Kabul testi `npm pack` çıktısını kurarak NodeNext TypeScript derlemesiyle üç girişin çözüldüğünü doğrular.

## Sonuçlar

P1-T16i dağıtım düzeltildikten sonra tamamlanır. `example-hello` event handler'ının JSON log üretimi bu göreve bağlıdır.

Yerel Log ve Pigment düzeltmelerinden üretilen iki `npm pack` arşivi aynı temiz uygulamada kuruldu. Log'un üç girişi ve Pigment'in alt girişi ESM ve CommonJS ile açıldı. Log'un üç girişi NodeNext tip denetimini geçti. Kaynak testlerinde Log 537, Pigment 692 test geçti. İki düzeltmenin npm'de yayımlanması gerekiyor.

Ayrı WrongForm çalışma kopyasında `example-hello` işçisi gerçek PostgreSQL olayından eklenti, tenant ve istek kimlikleriyle JSON satırı yazdı. Eşzamanlı bağlamlar, hassas veri maskeleme ve Node 24 ile 26'da stdout ve stderr çıktısı doğrulandı. Aday kopyada `pnpm verify` 1.232, `pnpm test:db` 44 testle geçti.

Yerel Pigment `1.0.3` (`2d2fd0c`) ve Log `1.0.2` (`46d1f98`) için Node 22, 24 ve 26'da lint, tip, kapsam ve temiz npm kurulum kontrolleri geçti. Pigment 692, Log 537 kaynak testi çalıştırdı. Her sürümdeki ESM ve CommonJS paket testleri Node 18.20.8'de de geçti. Her paket için üç derleme aynı arşivi üretti. Log'un plugin sorguları gerçek kernel API'siyle, JSON çıkışı gerçek yazılabilir akışla doğrulandı.

Prova adayı Log `1.0.2`, Pigment `^1.0.3` ister. Önce Pigment arşivinin yayımlanması öngörülmüştü. İş akışları `actionlint` ile doğrulandı ve matris komutları yerelde çalıştırıldı.
Aday dalda `900951c` iki arşivi kullanır. `pnpm verify --maxWorkers=2` 1.255, `pnpm test:db` 45 testle geçti. Temiz Docker kurulumunda Chromium ile ilk yönetici kurulumu, TOTP, Mailpit daveti ve yeniden başlatma sonrası giriş doğrulandı.

Resmî npm kayıt sunucusundan kurulan Log `1.1.0` ve Pigment `1.1.0` ESM ve CommonJS girişlerini sağlıyor. Log'un ana, `plugins` ve `transports` girişleri NodeNext tip denetimini ve gerçek yazılabilir akışa JSON kaydı testini geçti. WrongForm bu yayımlanan sürümleri kullanır.

[Log kaynak deposu](https://github.com/ersinkoc/Log), [Pigment kaynak deposu](https://github.com/ersinkoc/Pigment)
