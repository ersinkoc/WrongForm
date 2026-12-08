# ADR 0937 — Webhook teslimat kimliğinin bölümler arasında tekilliği

Durum: Kabul edildi

## Bağlam

Webhook teslimatı kuruluş ve kimlikle deneme ve yeniden teslimat kayıtlarına bağlanır. Aynı olayın aynı uca ilk teslimatı tekildir ve yeniden teslimatlar kendi kimliklerini alır.

## Karar

`core.webhook_delivery_keys` teslimat kimliğini, kuruluşu, ucu, olayı, yeniden teslimat başvurusunu ve oluşturulma zamanını saklar. İlk teslimat tekilliği yalnız yeniden teslimat başvurusu boş satırlara uygulanır. İlgili kimlik değişiklikleri aynı işlemde dizine yansır. Teslimat durumu ve deneme sayısı dizini değiştirmez.

## Sonuçlar

Uygulama dizine doğrudan erişmez. İstek gövdesi, hedef adresi ve kimlik bilgileri dizine yazılmaz. Tarihsel doldurma ve bölüm geçişi ayrı işlemlerdir.
