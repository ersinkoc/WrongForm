# ADR 1327 — iPhone provasındaki metni önce tek yerel komutla gir

Durum: Kabul edildi

## Bağlam

[GitHub koşusunda](https://github.com/ersinkoc/WrongForm/actions/runs/49829846548/job/153534573943) gerçek iOS 16.0 Safari katılımcı formunu açtı. SafariDriver, e-posta alanında iki karakter karakter yazma denemesini bildirdi, ancak okunan tam değer beklenen değerle eşleşmedi.

## Karar

iPhone oturumlarında değeri denetlenen girişin ilk denemesinde tam metni tek bir yerel WebDriver komutuyla gönder. Alanın tamamını geri oku. Eşleşme yoksa alanı yeniden bulup temizle ve ADR 1304'teki karakter karakter yöntemi bir kez uygula. Komut hatasında doğrudan dur.

## Sonuçlar

Her başarılı giriş tarayıcıdan okunan tam değerle doğrulanır. Bu değişiklik yalnız iPhone oturumlarının otomasyonunu etkiler. Form kabulü yine e-posta doğrulamasını, PDF yüklemesini, açık rızayı ve kaydedilen yanıtı gerektirir.
