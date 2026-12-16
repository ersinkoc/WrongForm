# ADR 1325 — İkinci iOS test aygıtını CoreSimulator ile başlat

Durum: Kabul edildi

## Bağlam

[GitHub koşusunda](https://github.com/ersinkoc/WrongForm/actions/runs/49821472579/job/153504729725) ilk aygıt terminal veri geçişi hatası verdi. Koşu ilk aygıtı kaldırıp yenisini oluşturdu. İkinci Simulator uygulaması örneği yeni aygıtı `Booted` durumuna getiremedi.

## Karar

ADR 1313 uyarınca ilk aygıtı Simulator uygulaması başlatır. ADR 1322'nin ikinci denemesinde yeni aygıt için tek açılış isteğini `simctl boot` gönderir. Aynı aygıtın `Booted` durumu ve veri geçişi yine doğrulanır. İkinci aygıt için Simulator uygulamasına açılış isteği gönderilmez.

## Sonuçlar

İkinci açılış komutu başarısız olursa özgün hata kodu döner ve geçici aygıt kaldırılır. iOS kabulü gerçek Safari oturumu ve kalıcı yanıt gerektirir.
