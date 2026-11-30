# 0078 — Log TypeScript dağıtımı

Durum: Önerildi

## Bağlam

Sunucu ve `ctx.log`, `@oxog/log` ile bağlamlı JSON log üretir. npm'deki `1.0.0` ve `1.0.1` paketleri çalışma zamanı girişlerini içeriyor. Paket manifestinde gösterilen TypeScript bildirimleri iki tarball'da da eksik.

`@oxog/pigment@1.0.2` yayımlanmış arşivde bulunmayan ESM yollarına işaret ediyor. Log ve Pigment'in CommonJS çıktıları da yalnız ESM girişi sunan `@oxog/plugin@1.0.3` ile derleme sırasında çözülmeli.

## Karar

Log paketinin ana giriş, `plugins` ve `transports` alt girişleri için ESM ve CommonJS tip bildirimlerini yayımlaması istenir. Kabul testi `npm pack` çıktısını kurarak NodeNext TypeScript derlemesiyle üç girişin çözüldüğünü doğrular.

## Sonuçlar

P1-T16i dağıtım düzeltildikten sonra tamamlanır. `example-hello` event handler'ının JSON log üretimi bu göreve bağlıdır.

Yerel Log ve Pigment düzeltmelerinden üretilen iki `npm pack` arşivi aynı temiz uygulamada kuruldu. Log'un üç girişi ve Pigment'in alt girişi ESM ve CommonJS ile açıldı. Log'un üç girişi NodeNext tip denetimini geçti. Kaynak testlerinde Log 536, Pigment 692 test geçti. İki düzeltmenin npm'de yayımlanması gerekiyor.

[Log kaynak deposu](https://github.com/ersinkoc/Log), [Pigment kaynak deposu](https://github.com/ersinkoc/Pigment)
