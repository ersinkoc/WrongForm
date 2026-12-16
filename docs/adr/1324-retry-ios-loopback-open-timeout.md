# ADR 1324 — iPhone başlangıç sayfasının açılmasını bir kez daha dene

Durum: Kabul edildi

## Bağlam

[iOS 16.0 koşusunda](https://github.com/ersinkoc/WrongForm/actions/runs/49823537675/job/153512202168) HTTPS hazır oldu ve simülatör sertifikayı kabul etti. Aynı koşunun salt okunur `/healthz` sayfasını açan `simctl openurl`, SafariDriver başlamadan `NSPOSIXErrorDomain` kod 60 ile zaman aşımına uğradı.

## Karar

Bu işletim sistemi zaman aşımında özgün hatayı günlüğe yaz ve aynı aygıt ile aynı hazır adreste açma komutunu bir kez daha dene. Diğer ilk hatalar ve ikinci hatalar kendi çıkış koduyla döner. SafariDriver, başlangıç sayfası komutu başarılı olunca başlar.

## Sonuçlar

Yeniden deneme salt okunur sağlık sayfasıyla sınırlıdır. Yayımlanmış formun, HTTPS doğrulaması, PDF yüklemesi, açık rıza ve kalıcı yanıtı kapsayan iOS kabulü ayrıca doğrulanır.
