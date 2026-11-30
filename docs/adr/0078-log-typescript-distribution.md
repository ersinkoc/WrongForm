# 0078 — Log TypeScript dağıtımı

Durum: Önerildi

## Bağlam

Sunucu ve `ctx.log`, `@oxog/log` ile bağlamlı JSON log üretir. npm'deki `1.0.0` ve `1.0.1` paketleri çalışma zamanı girişlerini içeriyor. Paket manifestinde gösterilen TypeScript bildirimleri iki tarball'da da eksik.

## Karar

Log paketinin ana giriş, `plugins` ve `transports` alt girişleri için ESM ve CommonJS tip bildirimlerini yayımlaması istenir. Kabul testi `npm pack` çıktısını kurarak NodeNext TypeScript derlemesiyle üç girişin çözüldüğünü doğrular.

## Sonuçlar

P1-T16i dağıtım düzeltildikten sonra tamamlanır. `example-hello` event handler'ının JSON log üretimi bu göreve bağlıdır.

[Log kaynak deposu](https://github.com/ersinkoc/Log)
