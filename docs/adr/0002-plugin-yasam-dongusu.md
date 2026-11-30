# 0002 — Eklenti yaşam döngüsü

Durum: Kabul edildi

## Bağlam

@oxog/plugin 1.0.3, tüketici önce kayıtlıyken dahi sağlayıcının asenkron başlatmasını bekledi. `isolate` başarısız başlatmayı hata callback'ine iletti ve bağımsız eklentiyi başlattı. Kapatma sırası ters kayıt sırasıydı.

## Karar

Kernel, başlatma ve hata bildirimi için @oxog/plugin kullanır. WrongForm katkılarının geri alınması ve güven seviyesine göre hata ele alma PluginHost sorumluluğudur.

## Sonuçlar

Ters topolojik kapatma paket sürümünde yoktur. @oxog/plugin'e eklenecek ve farklı kayıt sırasıyla test edilecek.
