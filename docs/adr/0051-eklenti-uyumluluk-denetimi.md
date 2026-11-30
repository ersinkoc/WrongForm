# 0051 — Eklenti uyumluluk denetimi

Durum: Kabul edildi

## Bağlam

CLI ve Vitest aynı eklenti kabul kurallarını çalıştırır. Bazı vld şemaları ve önceki props sürümleri otomatik örnek üretmeye uygun değildir.

## Karar

Kontroller yapılandırılmış sorun döndürür. Testler özel değer, validator ve eski props örneklerini verebilir. Saflık denetimi çağrıları aynı girdilerle çalıştırır ve değişen global anahtarları mümkün olduğunda temizler.

## Sonuçlar

CLI ve Vitest aynı hataları raporlar. Sözleşme bozulmaları tarayıcı uygulaması açılmadan yakalanabilir.
