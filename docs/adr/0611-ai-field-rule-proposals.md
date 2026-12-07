# ADR 0611 — Tek alan koşulu için uygulamaya hazır AI önerisi

Durum: Kabul edildi

## Bağlam

Form düzenleyicisinin kural paneli tek bir alan ve mantık ayarı üzerinde çalışıyor. Genel form önerisi birden çok işlem döndürebildiğinden bu ekranın daha dar bir sözleşmesi gerekiyor.

## Karar

Sunucu, kaydedilmiş taslak revizyonu ve alan için en fazla üç kez tek WFX koşulu ister. Yalnız mevcut kök alanlar ve açıklanabilir koşullar kullanılır. Önerilen şema engine ile denetlenir. Çıktıdaki açıklama AST'den üretilir. İstek ve sonuç öncesinde aynı yetki ve taslak revizyonu kontrol edilir.

## Sonuçlar

Başarılı yanıt koşulu, onu üreten taslak revizyonunu ve açıklamayı taşır. Normal düzenleme işlemi, kullanıcının onayıyla kaydı yapar.
