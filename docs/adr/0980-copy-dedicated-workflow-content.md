# ADR 0980 — İş akışı durumunu özel veritabanına kopyalama

Durum: Kabul edildi

## Bağlam

Yayımlanmış iş akışı kendi sürümüne, sürüm ise iş akışına başvurur. Çalıştırma girdileri işlenme sırasını PostgreSQL kimlik sütunuyla korur.

## Karar

`copy-workflows --offline` form ve yanıtları hazırlanmış hedefe iş akışı grubunu tek transaction içinde aktarır. Webhook isteği tablosunun sahibi çekirdeğin standart platform rolüne eşitlenir. Yayımlanmış sürüm kısıtı varsayılan olarak hemen doğrulanır. Kopya işlemi döngüsel başvuruyu kuruluş kapsamlı tanım ve sürüm yazımları boyunca erteler, ardından açıkça doğrular.

Girdi sıra numaraları aynen kopyalanır. Hedefin otomatik sıra değeri gerekiyorsa aynı işlemde en büyük kopyalanan değerin sonrasına ilerletilir. Hedef bir sonraki değeri zaten geçtiyse sayaç korunur. Çakışan veya fazla satır kopyayı geri alır.

## Sonuçlar

Kaynak veriler ve yönlendirme korunur. Bildirim özetleri birincil kullanıcı kimliklerine bağlı oldukları için kendi veri grubunda ele alınır.
