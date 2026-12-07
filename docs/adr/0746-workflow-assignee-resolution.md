# ADR 0746 — Akış atama hedefini çöz

Durum: Kabul edildi

## Bağlam

Bir görev adımının kişi, rol, ifade veya veri setinden atama yapması gerekir. Kaynak yanıtı açma yetkisi güncel çalışma alanında denetlenir.

## Karar

Kullanıcılar etkin üyelik ve yanıt okuma yetkisiyle seçilir. Ortak rol bir rol kimliği, kişi başına rol etkin üyeler üretir. İfade ve veri setinin e-postası etkin yetkili üyeyle eşleşirse kullanıcıya dönüşür. Doğrudan e-posta dış onaycıdır. Dolduran kişinin e-postası yalnız doğrulanmışsa dış onaycı olabilir. Veri seti okuması aynı kuruluşun etkin sürümünden yapılır.

## Sonuçlar

Eksik veya uygun olmayan hedef atama üretmez. Atama çözümü ağ isteği yapmaz ve yanıt değerlerini kayda geçirmez.
