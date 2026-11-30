# 0057 — EnvGuard TypeScript dağıtımı

Durum: Kabul edildi

## Bağlam

P1-T07g, `WRONGFORM_*` ortam ayarlarını `@oxog/envguard` ile yükler. Yayımlanmış `1.0.0` paketinin `exports` ve `types` alanları `dist/index.d.ts` ve entegrasyon deklarasyonlarını gösterir. npm tarball bu dosyaları içermiyor.

## Karar

EnvGuard'a npm dağıtımı için deklarasyon üretimi ve kurulu paket üzerinde NodeNext TypeScript derleme testi eklenmesi istenir. Varsayılan root export ve Node entegrasyonu yayımlanan tiplerle çözülebilmelidir.

## Sonuçlar

WrongForm'un bağımsız vld ayar şeması kullanılabilir. Ortamdan tam açılış akışı TypeScript dağıtımı düzeltildikten sonra tamamlanır.

Kaynak dalı için hazırlanan yerel düzeltme deklarasyon üretimini açtı ve üretimi durduran tip hatalarını giderdi. 524 EnvGuard testi geçti. Temiz kuruluma eklenen `npm pack` arşivinde NodeNext derlemesi, ESM ve CommonJS ile ana giriş ve `/node` entegrasyonu doğrulandı.

Yerel `1.0.1` adayı (`daae0f5`), ana giriş ile Node, Vite ve Next.js girişlerinde ESM için `.d.ts`, CommonJS için `.d.cts` eşlemesini yayın haritasına ekledi. Yayın öncesi komut ESLint 10 tipli lint, tip denetimi, 524 kaynak testi ve npm arşivinin temiz projeden NodeNext derlemesini çalıştırıyor. Dört girişte doğrulama ve `/node` girişinde gerçek `.env` yükleme ESM ve CommonJS üzerinden 10 dağıtım testiyle doğrulandı.

Node 22.23.5, 24.22.3 ve 26.13.1'de temiz kurulum ve yayın öncesi komut tamamlandı. Üç derleme arşivi bayt düzeyinde aynı. Node 18.20.8 ile kurulu arşivin 10 çalışma zamanı testi de geçti. GitHub Actions iş akışı `actionlint` ile doğrulandı ve matris komutları yerelde çalıştırıldı.

WrongForm adayındaki `4c17c6d` bu arşivi kullanıyor. `pnpm verify --maxWorkers=2` kapsamında 1.255, Postgres grubunda 45 test geçti. Sıfırdan Docker Compose kurulumu Chromium'da yönetici kurulumu, TOTP, Mailpit daveti ve yeniden başlatma sonrası bağlantıyla giriş akışlarını tamamladı.

`P1-T07g`, `ADR 0123` uyarınca kilitlenen EnvGuard `1.0.1` arşiviyle tamamlandı.

Kaynak [EnvGuard npm dağıtımı](https://www.npmjs.com/package/@oxog/envguard/v/1.0.0).
