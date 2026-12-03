# ADR 0447 — Gelen kutusundan çıktı programı

Durum: Kabul edildi

## Bağlam

Kullanıcılar aynı yanıt görünümünü düzenli olarak ekibe ulaştırmak ve bir sonraki çalışmayı görmek ister.

## Karar

Dışa aktarma penceresi tek seferlik çıktı ile programlar için klavye erişimli sekmeler sunar. Yeni program geçerli filtreyi ve seçilirse görünen kolonları kaydeder. Tekrarlama için günlük saat, haftalık gün ve saat veya beş alanlı cron seçilebilir. Saat dilimi tarayıcı ayarından başlar ve değiştirilebilir. Alıcılar adla aranır, seçilen üyeler kaldırılabilir ve seçim yirmi üyeyle sınırlıdır.

Program kartı biçim, durum, alıcı sayısı, sonraki çalışmanın yerel zamanı ve son çalışmanın özetini gösterir. Düzenleme kayıtlı filtreyle açılır ve güncel revizyonu kullanır. Durdurma ve yeniden başlatma için karttaki eylem kullanılır.

## Sonuçlar

Tekil yanıt seçiminin dışa aktarma penceresi seçili yanıtların anlık çıktısını sunar. Program ayarları formun filtrelenmiş gelen kutusundan açılır.
