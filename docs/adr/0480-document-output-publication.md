# ADR 0480 — Belge çıktısının yayımlanması

Durum: Kabul edildi

## Bağlam

Render sırasında yanıt düzenlenebilir, başka çalışma alanına taşınabilir veya arındırılabilir. Özel depo ve PostgreSQL ayrı işlemler yürütür.

## Karar

Üretim işi başladığında ayrılmış belge ve dosya kimliklerini her denemede kullanır. Yayım işlemi yanıt satırını ve etkin form/çalışma alanını kilitler. Yanıtın revizyonu ve arındırma durumu ile seçili şablon sürümü doğrulanır. Zaten tamamlanan aynı iş ilk belge kaydını döndürür.

İş yalnız pozitif uzunluklu, en çok 32 MiB ve PDF başlıklı sağlayıcı çıktısını kanonik özel depoya yazar. Yazılan boyut denetlenir. Dosya ve belge kaydı, SHA-256 ve `document.generated` olayı tek PostgreSQL işleminde yazılır. Depo yazıldıktan sonra işlem kesilirse özel nesne yayımlanmış sayılmaz ve tekrar aynı nesne anahtarını kullanabilir.

## Sonuçlar

Yarım kalmış nesne bir belge adresinden erişilemez. Kaydedilmiş bir belge iş tekrarında yeniden yazılmaz. Var olan yanıt saklama politikası, yayımlanmış belgeler için geçerlidir.
