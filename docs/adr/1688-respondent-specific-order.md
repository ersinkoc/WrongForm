# ADR 1688: Katılımcıya özgü rastgele sıra

Durum: Kabul edildi

## Bağlam

Anketler yanıt yanlılığını azaltmak için soruları, bölümleri, seçenekleri ve matris satırlarını her katılımcıya farklı sırada gösterir (issue #10). Motorda `Math.random()` yasaktır ve motorun boyut sınırı doludur.

## Karar

- Sıra motorda değil `packages/schema` içindeki saf `shuffleForm(schema, seed)` ile kurulur. Sonuç aynı düğümleri ve anahtarları taşıyan bir şemadır. Yalnız 32 bit tamsayı işlemi kullanır, her JavaScript motorunda aynı sonucu verir.
- Tohum oturum kimliğidir (`rs_…`). Sunucu rastgele üretir, oturumda ve yanıtta zaten saklanır. Yeni sütun gerekmez. Taslak, dil değişimi ve yanıt düzenleme aynı sırayı gösterir.
- Ayarlar: `settings.shufflePages`, `page.shuffle`, `section.props.shuffle` ve alan `props.shuffle` (`options`, `choices`, `rows` listeleri). `pinned: true` olan sayfa, düğüm, seçenek ve satır yerinde kalır. Başlık gibi içerik düğümleri hep yerinde kalır.
- Sunucu gönderimi özgün şemayla doğrular. Kural, görünürlük ve değerler sıraya bağlı değildir.
- `shufflePages` sayfa geçiş kurallarıyla birlikte yayımlanamaz (`page.shuffle_flow`). Rastgele sırada ileri yönlü bir hedefin anlamı yoktur.
- Yanıt ayrıntısı tohumu yalnız sırası değişen formda `shuffleSeed` olarak verir. Yönetici özgün sıra ile katılımcının gördüğü sıra arasında geçiş yapar.

## Sonuçlar

- PDF ve dışa aktarma özgün sıradadır.
- Veri kümesi ve eklenti kaynaklı seçenekler karıştırılmaz.
- Kişisel verisi silinen yanıtın oturum bağı koptuğu için gördüğü sıra gösterilemez.
- Algoritma değişirse eski yanıtların sırası yanlış görünür. Test sabit bir sonucu korur.
- Tasarım önizlemesi özgün sırayı gösterir. WFX'e `shuffle` fonksiyonu eklenmez.
