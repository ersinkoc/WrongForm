# ADR 1321 — iPhone provasının yerel HTTPS sertifikasını doğrula

Durum: Kabul edildi

## Bağlam

iOS 16.0 Safari oturumu kuruldu, ancak [tanı çıktısı](https://github.com/ersinkoc/WrongForm/actions/runs/49812153335/artifacts/17008827279) form adresine ulaşılmadığını gösterdi. Katılımcı provasının HTTPS sertifikası koşuda üretiliyor ve simülatör tarafından güvenilen köklere eklenmiyordu.

## Karar

Geçici HTTPS uç noktasının IPv4 döngü adresi için üretilen bir günlük sertifikayı, seçili iPhone simülatörünün kök deposuna SafariDriver başlamadan yükle. Apple'ın aygıt kimliğine göre çalışan [`simctl keychain add-root-cert`](https://developer.apple.com/documentation/Xcode-Release-Notes/xcode-11_4-release-notes) komutunu kullan. iPhone Safari oturumunda sertifika doğrulamasını etkin tut. Güven kurulamazsa prova durur.

## Sonuçlar

Sertifika, ana sistemin güven deposuna yazılmaz. Geçici simülatör silindiğinde test güveni sona erer. Yayımlanmış formun gerçek iOS 16.0 Safari oturumunda tamamlanması ayrı bir kabul ölçütüdür.
