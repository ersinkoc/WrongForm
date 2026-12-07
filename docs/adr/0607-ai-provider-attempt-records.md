# ADR 0607 — AI sağlayıcı denemelerinin üstverisi

Durum: Kabul edildi

## Bağlam

Kullanım makbuzları kuruluş kotasını ve fiyatı uzlaştırır. İstemin hangi sürümle ve hangi hedefte çalıştığı, aynı istek içindeki ilk ve yedek denemelerde izlenebilir olmalıdır.

## Karar

Her ayrılmış sağlayıcı denemesi için aynı veritabanı işleminde bir iş kaydı ve kullanım makbuzu oluşur. Kayıt kuruluş, istek, özellik, hedef model, varsa doğrulanmış istem kimliği ve sürümü, başlama, tamamlanma ve durumu içerir. Builder isteminin kimliği özelliktir. Veriye soru sormada `data.ask.plan` ve `data.ask.answer` ayrı kimliklerdir.

Başarılı, başarısız ve iptal edilen denemelerin işi kullanım makbuzuyla aynı işlemde kapanır. Yedek deneme kendi satırına sahip olur. Kullanımın iş başvurusu kuruluş yabancı anahtarıdır. Eski makbuzlarda başvuru boş kalabilir.

## Sonuçlar

İstem metni, sağlayıcı anahtarı, form yanıtı ve model cevabı bu kaydın parçası değildir. Zaman damgaları süre hesabı için yeterlidir. Kuyruklanan kullanıcı işlerinin giriş ve çıktı yaşam döngüsü kendi özellikleriyle tanımlanır.
