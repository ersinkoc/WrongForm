# 0057 — EnvGuard TypeScript dağıtımı

Durum: Önerildi

## Bağlam

P1-T07g, `WRONGFORM_*` ortam ayarlarını `@oxog/envguard` ile yükler. Yayımlanmış `1.0.0` paketinin `exports` ve `types` alanları `dist/index.d.ts` ve entegrasyon deklarasyonlarını gösterir. npm tarball bu dosyaları içermiyor.

## Karar

EnvGuard'a npm dağıtımı için deklarasyon üretimi ve kurulu paket üzerinde NodeNext TypeScript derleme testi eklenmesi istenir. Varsayılan root export ve Node entegrasyonu yayımlanan tiplerle çözülebilmelidir.

## Sonuçlar

WrongForm'un bağımsız vld ayar şeması kullanılabilir. Ortamdan tam açılış akışı TypeScript dağıtımı düzeltildikten sonra tamamlanır.

Kaynak [EnvGuard npm dağıtımı](https://www.npmjs.com/package/@oxog/envguard/v/1.0.0).
