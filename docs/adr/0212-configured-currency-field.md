# 0212 — Para alanında yapılandırılmış para birimi

Durum: Kabul edildi

## Bağlam

Formlarda yazılan parasal tutar diline göre görünmeli ve hesaplara hassasiyet kaybetmeden aktarılabilmelidir.

## Karar

- İlk aşamada her alan tek bir üç harfli para kodu kullanır. Kod yanıtta büyük harflerle saklanır ve alanın yanında gösterilir. Yeni alan TRY ile başlar.
- Giriş birincil birimle yapılır. Girişi formun yerel basamakları ve ondalık ayracıyla çöz. Yazarken gruplama koyma. Geçerli tutarı odak dışındayken yerel gruplamayla biçimlendir.
- Alan ve WFX, ECMA-402 para birimi basamak sayısını paylaşır. Girişi kayan nokta ile çarpmadan işaretli güvenli alt birim tamsayısına çevir. Fazla basamak, aralık dışı değer veya farklı para kodu geçersizdir.
- Yanıtsız alan null olur. Geçersiz dolu metin düzenleme sırasında görünür kalır ve değer denetiminden geçemez. Dışa aktarım tutarı kesin bir ondalık metin, kodu ayrı sütun olarak verir.

## Sonuçlar

Saklanan yanıt `Money` biçimidir. Katılımcının para birimi seçmesi ve tutar sınırları katalogdaki sonraki aşamaya aittir.
