# ADR 0851 — Eski hassas yanıtları yerinde mühürle

Durum: Kabul edildi

## Bağlam

Henüz düzenlenmemiş eski yanıtlar, özgün yayınlarındaki hassas alanları açık saklayabilir. İşlem yanıtın içeriğini değiştirmeden saklama biçimini günceller.

## Karar

Kuruluş kapsamındaki artan yanıt kimliğiyle sınırlı grupları tara ve satırı işlem içinde kilitle. Özgün yayın şemasını ve mevcut mühürleyiciyi kullan. Hassas parçayı etkin sürümle şifrele. Yanıtın düzenleme ve içerik revizyonu ile kullanıcı geçmişini koru. Korunan alanın kopyası olan eski doğrulanmamış makbuz adresini şifreli alıcı deposuna taşı. Doğrulanmış adres kanıtını koru. Denetimde yalnız mühürlenen yanıt kimlikleri bulunur.

## Sonuçlar

Yeniden çalıştırma aynı kaydı tekrar değiştirmez. Grup hatasında tüm grup geri alınır. Kapsam veritabanındaki yanıt değerleridir. Yüklenmiş eklerin gövdesi ve daha önce oluşturulmuş belgeler kendi yaşam döngülerinde ele alınır.
