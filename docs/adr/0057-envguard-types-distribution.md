# 0057 — EnvGuard TypeScript dağıtımı

Durum: Önerildi

## Bağlam

P1-T07g, `WRONGFORM_*` ortam ayarlarını `@oxog/envguard` ile yükler. Yayımlanmış `1.0.0` paketinin `exports` ve `types` alanları `dist/index.d.ts` ve entegrasyon deklarasyonlarını gösterir. npm tarball bu dosyaları içermiyor.

## Karar

EnvGuard'a npm dağıtımı için deklarasyon üretimi ve kurulu paket üzerinde NodeNext TypeScript derleme testi eklenmesi istenir. Varsayılan root export ve Node entegrasyonu yayımlanan tiplerle çözülebilmelidir.

## Sonuçlar

WrongForm'un bağımsız vld ayar şeması kullanılabilir. Ortamdan tam açılış akışı TypeScript dağıtımı düzeltildikten sonra tamamlanır.

Kaynak dalı için hazırlanan yerel düzeltme deklarasyon üretimini açtı ve üretimi durduran tip hatalarını giderdi. 524 EnvGuard testi geçti. Temiz kuruluma eklenen `npm pack` arşivinde NodeNext derlemesi, ESM ve CommonJS ile ana giriş ve `/node` entegrasyonu doğrulandı. `P1-T07g` yeni npm sürümünü bekliyor.

Kaynak [EnvGuard npm dağıtımı](https://www.npmjs.com/package/@oxog/envguard/v/1.0.0).
