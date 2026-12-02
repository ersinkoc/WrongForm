# 0239 — Önizlemede test değerlerini sakla

Durum: Kabul edildi

## Bağlam

Bir formun koşullu akışını düzenleyen kişi aynı cevapları her denemede yeniden girmemeli.

## Karar

- Önizlemenin Test verileri dialogu, mevcut cevapları isimli bir senaryo olarak açık kullanıcı eylemiyle tarayıcıya kaydeder. Kayıtlar kuruluş, kullanıcı ve form kimlikleriyle kapsamlanır ve ayrı storage girdilerinde tutulur.
- Senaryo seçildiğinde motor mevcut form ve dil ile yeni bir deneme başlatır, kaydedilen cevaplar başlangıç verisi olur. Sıfırlama yeni boş deneme açar. Senaryo taslak revizyonunu ve gönderimleri değiştirmez.
- Okuma sırasında kayıt yapısı Vld ile doğrulanır. Bozuk kayıt diğer senaryoları engellemez. Tarayıcı kaydı kabul etmezse kullanıcı kayıt hatasını görür.

## Sonuçlar

Test senaryoları aynı tarayıcıda tekrar kullanılabilir. Sunucu saklama ve paylaşım akışı eklenmez.
