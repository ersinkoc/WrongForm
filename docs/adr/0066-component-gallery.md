# 0066 — Bileşen galerisi ve dokümantasyon giriş sayfası

Durum: Kabul edildi

## Bağlam

Tasarım sistemi örnekleri kaynak koddan bağımsız olarak tarayıcıda denenebilmelidir. Faz 8 bu uygulamayı proje dokümantasyonu ile genişletir.

## Karar

`apps/docs` içinde statik Vite girişini kullan. Galeri yerel `@wrongform/ui` public stil ve bileşen export'larını tüketir. UI derlemesinde `local-css` yükleyicisi sınıf eşlemelerini CSS ile birlikte üretir. Mod ve yön kontrolleri galeri örneklerine uygulanır.

## Sonuçlar

Üretim derlemesi statik HTML ve asset üretir. Rolldown bağımlılık modüllerini bölerken çalıştırma sırasını korur. Önizleme testi üretim dosyalarını Chromium'da yükler ve paketlenen UI stillerini doğrular.
