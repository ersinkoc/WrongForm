# ADR 0349 — Doldurma CSS derlemesine alan bileşenlerini kat

Durum: Kabul edildi

## Bağlam

Doldurma uygulaması alan bileşenlerini yayımlanmış eklenti paketinden dinamik olarak alır. Tailwind kaynak kümesine yalnız uygulama dosyaları girdiğinde alanın boşluk, genişlik ve renk sınıfları çıktıdan düşebilir.

## Karar

Doldurma derlemesi birinci parti `core-fields` bileşen kaynağını Tailwind'e ekler. Dosya aktarımı ve sihirbaz ilerlemesi aynı tam genişlikte, tema renkli CSS stilini kullanır. Üretim tarayıcı testi gerçek dosya ilerleme çubuğunun genişliğini ve kart içi boşluğunu ölçer.

## Sonuçlar

Mobil kart yapısı ve ilerleme ölçüsü korunur. Tema rengi tarayıcının yerel ilerleme görünümünde de tutarlıdır.
